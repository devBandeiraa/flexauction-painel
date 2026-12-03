'use client';

import * as React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Bell,
  Building2,
  ChartNoAxesColumn,
  DollarSign,
  Eye,
  LayoutGrid,
  List,
  Menu,
  MessageSquare,
  RefreshCw,
  Scale,
  Search,
  Settings,
  SquareKanban,
  Tag,
  Users,
  X,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { GRUPOS_NAVEGACAO, type IconeNavegacao, type ItemNavegacao } from './navegacao-tipos';

const ICONES: Record<IconeNavegacao, LucideIcon> = {
  visao: ChartNoAxesColumn,
  notificacoes: Bell,
  interessados: Users,
  funil: Zap,
  clientes: Building2,
  documentos: LayoutGrid,
  contas: DollarSign,
  conciliacao: RefreshCw,
  'relatorios-financeiros': ChartNoAxesColumn,
  politica: Scale,
  infraestrutura: Settings,
  implantacao: SquareKanban,
  versoes: Tag,
  suporte: MessageSquare,
  relatorios: List,
  auditoria: Eye,
};

/** Abaixo deste ponto o menu sai da coluna e vira gaveta (classe `lg:` do Tailwind). */
const CONSULTA_GAVETA = '(max-width: 1023.98px)';

// ---------------------------------------------------------------------------
// Gaveta: o estado que o botão da barra superior e o menu dividem
// ---------------------------------------------------------------------------

type Gaveta = {
  aberta: boolean;
  abrir: () => void;
  fechar: () => void;
  botao: React.RefObject<HTMLButtonElement>;
};

const ContextoGaveta = React.createContext<Gaveta | null>(null);

function useGaveta(): Gaveta {
  const gaveta = React.useContext(ContextoGaveta);
  if (!gaveta) throw new Error('MenuLateral e BotaoDoMenu precisam estar dentro de GavetaDoMenu.');
  return gaveta;
}

/**
 * Envolve a moldura para o botão "Abrir menu" (na barra superior) e o menu
 * lateral dividirem o mesmo estado. Em tela larga a gaveta não existe: o menu é
 * coluna fixa e o estado fica parado em "fechada".
 */
export function GavetaDoMenu({ children }: { children: React.ReactNode }) {
  const [aberta, setAberta] = React.useState(false);
  const botao = React.useRef<HTMLButtonElement>(null);
  const abrir = React.useCallback(() => setAberta(true), []);
  const fechar = React.useCallback(() => setAberta(false), []);
  const valor = React.useMemo(() => ({ aberta, abrir, fechar, botao }), [aberta, abrir, fechar]);
  return <ContextoGaveta.Provider value={valor}>{children}</ContextoGaveta.Provider>;
}

/** Botão da barra superior que abre a gaveta. Só aparece abaixo de 1024 px. */
export function BotaoDoMenu() {
  const { aberta, abrir, botao } = useGaveta();
  return (
    <button
      ref={botao}
      type="button"
      onClick={abrir}
      aria-expanded={aberta}
      aria-controls="menu-lateral"
      aria-label="Abrir menu"
      className="-ml-1 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-fx-md text-fx-text-2 transition-colors duration-150 hover:bg-fx-bg hover:text-fx-text-1 lg:hidden"
    >
      <Menu className="h-5 w-5" aria-hidden="true" />
    </button>
  );
}

// ---------------------------------------------------------------------------
// Menu lateral
// ---------------------------------------------------------------------------

function normalizar(texto: string): string {
  return texto.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
}

function campoEditavel(alvo: EventTarget | null): boolean {
  if (!(alvo instanceof HTMLElement)) return false;
  return (
    alvo.isContentEditable ||
    alvo instanceof HTMLInputElement ||
    alvo instanceof HTMLTextAreaElement ||
    alvo instanceof HTMLSelectElement
  );
}

export type MenuLateralProps = {
  itens: readonly ItemNavegacao[];
  /** Assinatura da marca, desenhada no servidor. */
  topo: React.ReactNode;
  /** Quem está trabalhando e o "Sair", desenhados no servidor. */
  rodape: React.ReactNode;
};

/**
 * Menu lateral do Painel: coluna fixa de 248 px a partir de 1024 px, gaveta
 * abaixo disso.
 *
 * A lista vem pronta de `navegacaoDoPainel` — o menu não decide o que cada
 * papel vê, só desenha e filtra pelo nome. A busca filtra os itens já visíveis;
 * "/" leva o foco a ela de qualquer lugar da tela que não seja um campo.
 */
export function MenuLateral({ itens, topo, rodape }: MenuLateralProps) {
  const { aberta, abrir, fechar, botao } = useGaveta();
  const caminho = usePathname();
  const [filtro, setFiltro] = React.useState('');
  const aside = React.useRef<HTMLElement>(null);
  const busca = React.useRef<HTMLInputElement>(null);
  const estavaAberta = React.useRef(false);

  // Trocar de tela fecha a gaveta: o item clicado já cumpriu o papel dela.
  React.useEffect(() => {
    fechar();
  }, [caminho, fechar]);

  // Abrir leva o foco para dentro; fechar o devolve ao botão que abriu, se o
  // foco estava na gaveta (clicar fora, num link do conteúdo, não é desviado).
  React.useEffect(() => {
    if (aberta) {
      estavaAberta.current = true;
      (busca.current ?? aside.current?.querySelector<HTMLElement>('a, button'))?.focus();
      const raiz = document.documentElement;
      const anterior = raiz.style.overflow;
      raiz.style.overflow = 'hidden';
      return () => {
        raiz.style.overflow = anterior;
      };
    }
    if (estavaAberta.current) {
      estavaAberta.current = false;
      const ativo = document.activeElement;
      if (!ativo || ativo === document.body || aside.current?.contains(ativo)) botao.current?.focus();
    }
    return undefined;
  }, [aberta, botao]);

  // Esc fecha; voltar a tela larga com a gaveta aberta também fecha.
  React.useEffect(() => {
    if (!aberta) return undefined;
    const aoTeclar = (evento: KeyboardEvent) => {
      if (evento.key === 'Escape') fechar();
    };
    const consulta = window.matchMedia(CONSULTA_GAVETA);
    const aoMudar = () => {
      if (!consulta.matches) fechar();
    };
    document.addEventListener('keydown', aoTeclar);
    consulta.addEventListener('change', aoMudar);
    return () => {
      document.removeEventListener('keydown', aoTeclar);
      consulta.removeEventListener('change', aoMudar);
    };
  }, [aberta, fechar]);

  // "/" leva à busca do menu, como o atalho desenhado no próprio campo.
  React.useEffect(() => {
    const aoTeclar = (evento: KeyboardEvent) => {
      if (evento.key !== '/' || evento.ctrlKey || evento.metaKey || evento.altKey) return;
      if (campoEditavel(evento.target) || !busca.current) return;
      evento.preventDefault();
      // Em tela estreita a busca está dentro da gaveta fechada: abrir já foca.
      if (window.matchMedia(CONSULTA_GAVETA).matches && !aberta) {
        abrir();
        return;
      }
      busca.current.focus();
    };
    document.addEventListener('keydown', aoTeclar);
    return () => document.removeEventListener('keydown', aoTeclar);
  }, [aberta, abrir]);

  const termo = normalizar(filtro);
  const visiveis = termo ? itens.filter((item) => normalizar(item.rotulo).includes(termo)) : itens;
  const grupos = GRUPOS_NAVEGACAO.map((grupo) => ({
    ...grupo,
    itens: visiveis.filter((item) => item.grupo === grupo.chave),
  })).filter((grupo) => grupo.itens.length > 0);

  return (
    // A coluna estica até o fim da página e leva o fundo da barra: o `aside`
    // fica preso ao topo dela com a altura da janela, e a impressão ou a
    // captura da página inteira não mostram a coluna terminando na dobra.
    // Abaixo de `lg` a coluna não tem largura — a gaveta é `fixed`.
    <div className="shrink-0 lg:w-[248px] lg:bg-fx-sidebar-bg">
      {/* Véu da gaveta. Fora do alcance do teclado: o Esc e o botão "Fechar
          menu" fazem o mesmo para quem não usa ponteiro. */}
      <div
        aria-hidden="true"
        onClick={fechar}
        className={cn(
          'fixed inset-0 z-30 bg-fx-brand-navy transition-opacity duration-200 lg:hidden',
          aberta ? 'opacity-50' : 'pointer-events-none opacity-0',
        )}
      />

      <aside
        ref={aside}
        id="menu-lateral"
        aria-label="Menu do Painel"
        data-superficie="escura"
        className={cn(
          'flex w-[248px] shrink-0 flex-col bg-fx-sidebar-bg text-white',
          'lg:sticky lg:top-0 lg:h-dvh',
          'max-lg:fixed max-lg:inset-y-0 max-lg:left-0 max-lg:z-40 max-lg:shadow-fx-elevated',
          // Abrindo, `visibility` vira na hora — no instante zero de uma
          // transição ela ainda vale `hidden`, e o foco que o efeito leva para
          // a busca seria recusado. Fechando, ela espera o deslize terminar.
          aberta
            ? 'max-lg:visible max-lg:translate-x-0 max-lg:[transition:transform_200ms_ease-out]'
            : 'max-lg:invisible max-lg:-translate-x-full max-lg:[transition:transform_200ms_ease-out,visibility_0s_linear_200ms]',
        )}
      >
        <div className="flex h-16 shrink-0 items-center justify-between gap-2 pl-5 pr-3">
          {topo}
          <button
            type="button"
            onClick={fechar}
            aria-label="Fechar menu"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-fx-md text-fx-sidebar-text transition-colors duration-150 hover:bg-fx-sidebar-active hover:text-white lg:hidden"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {itens.length > 0 ? (
          <div className="shrink-0 px-4 pb-3 pt-2">
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fx-sidebar-text"
                aria-hidden="true"
              />
              <input
                ref={busca}
                type="search"
                value={filtro}
                onChange={(evento) => setFiltro(evento.target.value)}
                onKeyDown={(evento) => {
                  if (evento.key === 'Escape' && filtro) {
                    evento.stopPropagation();
                    setFiltro('');
                  }
                }}
                placeholder="Pesquisar menu"
                aria-label="Pesquisar menu"
                aria-controls="menu-lateral-areas"
                autoComplete="off"
                className="h-9 w-full rounded-fx-md bg-fx-sidebar-active pl-9 pr-9 text-[13px] leading-[18px] text-white placeholder:text-fx-text-3 [&::-webkit-search-cancel-button]:hidden"
              />
              <kbd
                aria-hidden="true"
                className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 rounded-fx-sm bg-fx-sidebar-divider px-1.5 font-sans text-[11px] leading-4 text-fx-sidebar-text"
              >
                /
              </kbd>
            </div>
            <p className="sr-only" aria-live="polite">
              {termo
                ? `${visiveis.length} ${visiveis.length === 1 ? 'área encontrada' : 'áreas encontradas'}`
                : ''}
            </p>
          </div>
        ) : null}

        <nav
          id="menu-lateral-areas"
          aria-label="Áreas do Painel"
          className="min-h-0 flex-1 overflow-y-auto px-3 pb-4 [scrollbar-width:thin]"
        >
          {grupos.map((grupo) => (
            <div key={grupo.chave}>
              <p
                id={`menu-grupo-${grupo.chave}`}
                className="px-3 pb-1.5 pt-3.5 text-[11px] font-semibold uppercase leading-[14px] tracking-[0.05em] text-fx-text-3"
              >
                {grupo.rotulo}
              </p>
              <ul aria-labelledby={`menu-grupo-${grupo.chave}`} className="flex flex-col gap-0.5">
                {grupo.itens.map((item) => {
                  const Icone = ICONES[item.icone];
                  return (
                    <li key={item.href}>
                      <Link
                        href={item.href}
                        aria-current={item.atual ? 'page' : undefined}
                        className={cn(
                          'relative flex h-9 items-center gap-2.5 rounded-fx-md px-3 text-[13px] leading-[18px] transition-colors duration-150',
                          item.atual
                            ? 'bg-fx-sidebar-active font-semibold text-white before:absolute before:left-0 before:top-[9px] before:h-[18px] before:w-[3px] before:rounded-fx-pill before:bg-fx-gradient-v'
                            : 'font-medium text-fx-sidebar-text hover:bg-fx-sidebar-active hover:text-white',
                        )}
                      >
                        <Icone className="h-[18px] w-[18px] shrink-0" strokeWidth={1.8} aria-hidden="true" />
                        <span className="min-w-0 flex-1 truncate">{item.rotulo}</span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
          {termo && grupos.length === 0 ? (
            <p className="px-3 pt-3.5 text-[13px] leading-[18px] text-fx-sidebar-text">
              Nenhuma área com esse nome.
            </p>
          ) : null}
        </nav>

        {rodape}
      </aside>
    </div>
  );
}
