import Link from 'next/link';

/**
 * Raiz da plataforma. Não é página pública de marketing — a landing cumpre esse
 * papel. Aqui só encaminha para as duas áreas autenticadas.
 */
export default function RaizPage() {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center gap-8 px-6 py-16">
      <div className="space-y-2">
        <p className="font-display text-sm font-semibold uppercase tracking-[0.14em] text-coral-text">
          FlexAuction
        </p>
        <h1 className="font-display text-2xl font-semibold text-navy">Plataforma de Gestão</h1>
        <p className="text-sm text-muted">Escolha a área de acesso.</p>
      </div>
      <nav className="grid gap-3">
        <Link
          href="/central/login"
          className="rounded-lg border border-line bg-surface px-5 py-4 text-sm font-medium text-ink shadow-card transition-colors hover:border-line-strong"
        >
          Central do Cliente
          <span className="mt-1 block text-xs font-normal text-muted">
            Para empresas clientes da FlexAuction
          </span>
        </Link>
        <Link
          href="/admin/login"
          className="rounded-lg border border-line bg-surface px-5 py-4 text-sm font-medium text-ink shadow-card transition-colors hover:border-line-strong"
        >
          Painel Administrativo
          <span className="mt-1 block text-xs font-normal text-muted">
            Acesso restrito à equipe FlexAuction
          </span>
        </Link>
      </nav>
    </main>
  );
}
