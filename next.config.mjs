/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // O driver de banco é nativo do Node (node:sqlite) e nunca deve ser
  // empacotado pelo bundler do servidor.
  experimental: {
    serverComponentsExternalPackages: ['node:sqlite'],
  },
};

export default nextConfig;
