import type { Metadata, Viewport } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: {
    default: 'Plataforma de Gestão — FlexAuction',
    template: '%s | FlexAuction',
  },
  description:
    'Painel Administrativo e Central do Cliente da FlexAuction: cadastro, contratos, financeiro, infraestrutura e suporte.',
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  themeColor: '#FAFAF8',
  width: 'device-width',
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-BR">
      <body className="min-h-dvh antialiased">{children}</body>
    </html>
  );
}
