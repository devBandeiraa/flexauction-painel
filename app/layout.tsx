import type { Metadata, Viewport } from 'next';
import { Inter, Poppins } from 'next/font/google';
import './globals.css';

/**
 * As mesmas duas famílias da landing, auto-hospedadas pelo `next/font`: Inter
 * carrega a interface inteira e Poppins só o que é título e marca. Fonte do
 * sistema como voz da marca seria uma identidade diferente da que já existe —
 * e a CSP (`font-src 'self'`) não permitiria buscar de fora de todo modo.
 */
const inter = Inter({
  subsets: ['latin'],
  variable: '--fonte-inter',
  display: 'swap',
});

const poppins = Poppins({
  subsets: ['latin'],
  weight: ['500', '600', '700'],
  variable: '--fonte-poppins',
  display: 'swap',
});

export const metadata: Metadata = {
  title: {
    default: 'Plataforma de Gestão — FlexAuction',
    template: '%s | FlexAuction',
  },
  description:
    'Painel Administrativo e Central do Cliente da FlexAuction: cadastro, contratos, financeiro, infraestrutura e suporte.',
  // Só o PNG: é a marca oficial da FlexAuction. O `favicon.svg` traz o símbolo
  // antigo de dois blocos e, listado antes, era o que o navegador escolhia.
  icons: {
    icon: [{ url: '/favicon.png', type: 'image/png' }],
    apple: '/favicon.png',
  },
  // Área autenticada não entra em índice de busca.
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  themeColor: '#FAFAF8',
  width: 'device-width',
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-BR" className={`${inter.variable} ${poppins.variable}`}>
      <body className="min-h-dvh antialiased">{children}</body>
    </html>
  );
}
