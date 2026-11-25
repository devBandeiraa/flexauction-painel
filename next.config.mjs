/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // O driver de banco é nativo do Node (node:sqlite) e nunca deve ser
  // empacotado pelo bundler do servidor.
  experimental: {
    serverComponentsExternalPackages: ['node:sqlite'],
    serverActions: {
      // O envio de documento é uma Server Action que recebe o arquivo inteiro
      // no corpo (seção 4.4), e o teto padrão do Next.js é 1 MB — abaixo do
      // limite da própria aplicação. O valor fica um pouco acima de
      // DOCUMENTO_TAMANHO_MAXIMO_BYTES (15 MiB) por causa do envelope do
      // multipart: quem recusa por tamanho é a aplicação, com mensagem que diz
      // o limite, e não o framework com um erro genérico.
      bodySizeLimit: '17mb',
    },
  },
};

export default nextConfig;
