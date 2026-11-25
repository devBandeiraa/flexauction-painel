import { LogOut } from 'lucide-react';
import { Botao } from '@/components/ui/Botao';
import { Marca } from '@/components/marca/Marca';
import { Aviso } from '@/components/ui/Aviso';

export type CartaoSessaoProps = {
  area: string;
  nome: string;
  email: string;
  papel: string;
  organizacao?: string | null;
  abertaEm: string;
  expiraEm: string;
  /** Server Action de logout da área. */
  acaoSair: (dados: FormData) => Promise<void>;
  tokenCsrf: string;
  /** O que esta área ainda não tem, dito sem rodeio. */
  pendente: string;
};

const formatador = new Intl.DateTimeFormat('pt-BR', {
  dateStyle: 'short',
  timeStyle: 'short',
  timeZone: 'America/Sao_Paulo',
});

function quando(iso: string): string {
  return formatador.format(new Date(iso));
}

/**
 * Página autenticada da fase 1: confirma de quem é a sessão e permite sair.
 *
 * Não é o painel da área — ele chega nas fases seguintes. Por isso o estado
 * vazio diz o que falta em vez de encher a tela com caixas vazias ou número
 * inventado: dado falso em tela de gestão é pior que tela curta.
 */
export function CartaoSessao({
  area,
  nome,
  email,
  papel,
  organizacao,
  abertaEm,
  expiraEm,
  acaoSair,
  tokenCsrf,
  pendente,
}: CartaoSessaoProps) {
  const linhas: Array<[string, string]> = [
    ['Usuário', nome],
    ['E-mail', email],
    ['Perfil', papel],
    ...(organizacao ? ([['Empresa', organizacao]] as Array<[string, string]>) : []),
    ['Sessão aberta em', quando(abertaEm)],
    ['Expira em', quando(expiraEm)],
  ];

  return (
    <div className="mx-auto w-full max-w-2xl space-y-8 px-5 py-10 sm:px-8 sm:py-14">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <Marca area={area} />
        <form action={acaoSair}>
          <input type="hidden" name="_csrf" value={tokenCsrf} />
          <Botao type="submit" variante="neutro">
            <LogOut className="h-4 w-4" aria-hidden="true" />
            Sair
          </Botao>
        </form>
      </div>

      <div className="space-y-2">
        <h1 className="font-display text-2xl font-semibold tracking-[-0.02em] text-navy">
          Sessão aberta
        </h1>
        <p className="text-sm leading-relaxed text-muted">
          A autenticação está funcionando e esta sessão vale somente para esta área.
        </p>
      </div>

      <dl className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface shadow-card">
        {linhas.map(([rotulo, valor]) => (
          <div
            key={rotulo}
            className="grid gap-1 px-4 py-3 sm:grid-cols-[11rem_minmax(0,1fr)] sm:gap-4 sm:px-5"
          >
            <dt className="text-[0.8125rem] text-muted">{rotulo}</dt>
            <dd className="break-words text-[0.9375rem] font-medium text-ink">{valor}</dd>
          </div>
        ))}
      </dl>

      <Aviso tom="informacao" titulo="Esta tela é provisória">
        {pendente}
      </Aviso>
    </div>
  );
}
