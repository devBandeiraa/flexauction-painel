/**
 * Cabeçalhos de segurança da resposta HTTP (seção 8).
 *
 * Este módulo é **puro**: recebe o que precisa por parâmetro e devolve um mapa
 * de cabeçalhos. Nenhum import de `node:*` e nenhuma leitura de `process.env`,
 * porque ele é consumido pelo `middleware.ts`, que roda no runtime de borda do
 * Next.js 14 — onde módulo nativo do Node não existe.
 *
 * O que cada cabeçalho resolve:
 *
 *  * **CSP**: a defesa de fundo contra XSS. Script só da própria origem e com o
 *    nonce da requisição; `object-src 'none'` e `base-uri 'none'` fecham dois
 *    desvios clássicos; `frame-ancestors 'none'` impede enquadramento;
 *    `form-action 'self'` impede que um formulário injetado poste para fora.
 *  * **HSTS**: só em produção. Em desenvolvimento o host é `http://localhost`, e
 *    mandar o navegador fixar HTTPS para `localhost` atrapalha todo projeto que
 *    rode na mesma máquina.
 *  * **nosniff**: documento privado servido com `Content-Type` correto não pode
 *    ser reinterpretado como HTML.
 *  * **X-Frame-Options**: redundante com `frame-ancestors`, mantido para
 *    navegador antigo.
 *  * **Referrer-Policy**: o caminho de uma página da Central pode conter id;
 *    ele não vai embutido no referer de um link externo.
 *  * **Permissions-Policy**: a plataforma não usa câmera, microfone nem
 *    geolocalização; negar por padrão evita que um script injetado peça.
 */

export type OpcoesCabecalhos = {
  /** Nonce da requisição, gerado por quem monta a resposta. */
  nonce: string;
  /** `true` em produção: liga HSTS e tira as folgas de desenvolvimento. */
  producao: boolean;
};

/** Diretivas da CSP, na ordem em que são emitidas. */
export function politicaConteudo({ nonce, producao }: OpcoesCabecalhos): string {
  // O Next.js em desenvolvimento usa `eval` para hot reload e injeta estilo
  // inline; em produção o script carregado pelo nonce dispensa as duas folgas.
  const scriptDev = producao ? '' : " 'unsafe-eval'";
  // `strict-dynamic` deixa o script já aprovado pelo nonce carregar os pedaços
  // do próprio bundle sem listar cada arquivo.
  const diretivas = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${scriptDev}`,
    // Estilo inline continua necessário: o Next.js injeta `<style>` na página.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    // `connect-src` cobre o websocket do hot reload em desenvolvimento.
    producao ? "connect-src 'self'" : "connect-src 'self' ws: wss:",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "frame-src 'none'",
    "worker-src 'self' blob:",
    "manifest-src 'self'",
  ];
  if (producao) diretivas.push('upgrade-insecure-requests');
  return diretivas.join('; ');
}

export function cabecalhosSeguranca(opcoes: OpcoesCabecalhos): Record<string, string> {
  const cabecalhos: Record<string, string> = {
    'Content-Security-Policy': politicaConteudo(opcoes),
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': [
      'accelerometer=()',
      'camera=()',
      'geolocation=()',
      'gyroscope=()',
      'magnetometer=()',
      'microphone=()',
      'payment=()',
      'usb=()',
    ].join(', '),
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'X-DNS-Prefetch-Control': 'off',
    'X-Permitted-Cross-Domain-Policies': 'none',
  };

  if (opcoes.producao) {
    // 2 anos, subdomínios incluídos. `preload` fica de fora até que o domínio
    // definitivo esteja decidido: entrar na lista de preload é irreversível na
    // prática, e isso é decisão humana.
    cabecalhos['Strict-Transport-Security'] = 'max-age=63072000; includeSubDomains';
  }

  return cabecalhos;
}

/**
 * Resposta que nunca deve ser guardada em cache compartilhado: tela
 * autenticada, documento com link assinado, resposta de API com dado de uma
 * organização só.
 */
export const CABECALHOS_SEM_CACHE: Record<string, string> = {
  'Cache-Control': 'no-store, max-age=0, must-revalidate',
  Pragma: 'no-cache',
};
