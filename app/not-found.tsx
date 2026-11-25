import Link from 'next/link';
import { Marca } from '@/components/marca/Marca';

export const metadata = { title: 'Página não encontrada' };

/**
 * 404 da plataforma.
 *
 * Não diz o que existiria no endereço pedido: numa área multiempresa, "esta
 * fatura é de outra empresa" e "esta fatura não existe" precisam ser a mesma
 * resposta, senão o 404 vira sonda para descobrir ids válidos.
 */
export default function NaoEncontrada() {
  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center gap-7 px-6 py-16">
      <Marca />
      <div className="space-y-2">
        <h1 className="font-display text-2xl font-semibold tracking-[-0.02em] text-navy">
          Página não encontrada
        </h1>
        <p className="text-sm leading-relaxed text-muted">
          O endereço não existe ou você não tem acesso a ele. Se chegou por um link antigo,
          volte pela entrada da sua área.
        </p>
      </div>
      <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
        <Link
          href="/central"
          className="font-medium text-coral-text underline-offset-4 transition-colors hover:underline"
        >
          Central do Cliente
        </Link>
        <Link
          href="/admin"
          className="font-medium text-ink-soft underline-offset-4 transition-colors hover:text-ink hover:underline"
        >
          Painel Administrativo
        </Link>
      </div>
    </div>
  );
}
