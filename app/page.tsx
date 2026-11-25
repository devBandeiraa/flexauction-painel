import Link from 'next/link';
import { Building2, ChevronRight, ShieldCheck } from 'lucide-react';
import { Marca } from '@/components/marca/Marca';

/**
 * Raiz da plataforma. Não é página pública de marketing — a landing cumpre esse
 * papel. Aqui só se escolhe a porta, e as duas portas são diferentes de fato:
 * autenticação própria, cookie próprio, sessão própria.
 */
const PORTAS = [
  {
    href: '/central/login',
    titulo: 'Central do Cliente',
    descricao: 'Para empresas clientes: cadastro, contratos, faturas e chamados.',
    Icone: Building2,
  },
  {
    href: '/admin/login',
    titulo: 'Painel Administrativo',
    descricao: 'Acesso restrito à equipe FlexAuction, com segundo fator obrigatório.',
    Icone: ShieldCheck,
  },
] as const;

export default function RaizPage() {
  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center gap-9 px-6 py-16">
      <Marca />

      <div className="space-y-2">
        <h1 className="font-display text-2xl font-semibold tracking-[-0.02em] text-navy">
          Plataforma de Gestão
        </h1>
        <p className="text-sm leading-relaxed text-muted">
          Escolha por onde entrar. Cada área tem acesso e permissões próprios.
        </p>
      </div>

      <nav className="grid gap-3">
        {PORTAS.map(({ href, titulo, descricao, Icone }) => (
          <Link
            key={href}
            href={href}
            className="group flex items-start gap-3.5 rounded-lg border border-line bg-surface px-4 py-4 shadow-card transition-colors duration-150 hover:border-line-strong hover:bg-surface-sunken"
          >
            <Icone className="mt-0.5 h-5 w-5 shrink-0 text-coral-text" aria-hidden="true" />
            <span className="min-w-0 flex-1">
              <span className="block text-[0.9375rem] font-medium text-ink">{titulo}</span>
              <span className="mt-1 block text-[0.8125rem] leading-relaxed text-muted">
                {descricao}
              </span>
            </span>
            <ChevronRight
              className="mt-0.5 h-4 w-4 shrink-0 text-muted transition-transform duration-150 group-hover:translate-x-0.5"
              aria-hidden="true"
            />
          </Link>
        ))}
      </nav>
    </div>
  );
}
