import './tokens.css';
import './painel.css';

/**
 * Escopo visual do Painel Administrativo.
 *
 * Só põe o atributo que liga `tokens.css` e `painel.css` a tudo dentro de
 * `/admin` — login e segundo fator incluídos. Não lê sessão, não decide acesso
 * e não desenha moldura: isso continua em cada página e em `MolduraPainel`.
 */
export default function LayoutDoPainel({ children }: { children: React.ReactNode }) {
  return (
    <div data-area="painel" className="min-h-dvh">
      {children}
    </div>
  );
}
